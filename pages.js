/* ==========================================================================
   TalentAI ATS - page controllers
   Each Django view/template pair becomes one function keyed by
   <body data-page="...">. HTMX behaviour (live filtering, in-place row
   updates, AI panel polling) is re-implemented with plain JS.
   ========================================================================== */
(function () {
  "use strict";

  const DB = window.TalentDB;
  const U = window.UI;
  const { esc, URL: L } = U;

  /* ------------------------------------------------------------------ */
  /* shared bits                                                         */
  /* ------------------------------------------------------------------ */
  const isAccepting = (job) =>
    job.status === "open" && (!job.deadline || job.deadline >= new Date().toISOString().slice(0, 10));

  const where = (job) => (job.is_remote ? "Remote" : job.location || "Location not specified");

  function debounce(fn, ms) {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  }

  /* query-string <-> form state (replaces hx-push-url) */
  function queryObject() {
    const o = {};
    new URLSearchParams(location.search).forEach((v, k) => { o[k] = v; });
    return o;
  }
  function pushQuery(form, page, extra) {
    const p = new URLSearchParams(extra || "");
    new FormData(form).forEach((v, k) => { if (v !== "") p.set(k, v); });
    if (page > 1) p.set("page", page);
    const qs = p.toString();
    history.pushState({}, "", location.pathname + (qs ? "?" + qs : ""));
  }

  /* ---- fake AI scoring (replaces Celery + Groq pipeline) ---- */
  function scoreApplication(app) {
    const job = DB.job(app.job_id);
    const resume = DB.resume(app.resume_id);
    const have = ((resume && resume.parsed_data && resume.parsed_data.skills) || []).map((s) => s.toLowerCase());
    const req = job.required_skills;
    const matched = req.filter((s) => have.indexOf(s) !== -1);
    const missing = req.filter((s) => have.indexOf(s) === -1);
    const years = (resume && resume.parsed_data && resume.parsed_data.total_experience_years) || 0;
    const expRatio = job.min_experience_years ? Math.min(1, years / job.min_experience_years) : 1;
    const ratio = req.length ? matched.length / req.length : 0.6;
    app.match_score = Math.max(5, Math.min(98, Math.round(ratio * 75 + expRatio * 25)));
    app.matched_skills = matched;
    app.missing_skills = missing;
    app.ai_summary = `${DB.user(app.candidate_id).first_name} shows ${app.match_score >= 75 ? "a strong" : app.match_score < 40 ? "a limited" : "a moderate"} alignment with the role` +
      (matched.length ? `, with relevant experience across ${matched.slice(0, 3).join(", ")}.` : ".") +
      (missing.length ? ` Consider probing depth in ${missing.slice(0, 2).join(" and ")}.` : " No notable gaps were identified.");
    app.ai_status = "done";
    app.ai_error = "";
  }

  /* ------------------------------------------------------------------ */
  /* AI panel (_ai_panel.html)                                           */
  /* ------------------------------------------------------------------ */
  function aiPanelHTML(app) {
    const busy = app.ai_status === "pending" || app.ai_status === "processing";
    let h = `<article id="ai-panel" class="ai-panel ai-panel--${esc(app.ai_status)}">
  <header class="ai-panel__header">
    <div><p class="ai-panel__eyebrow">Candidate intelligence</p><h2>AI assessment</h2></div>`;
    if (app.match_score !== null && app.match_score !== undefined) {
      h += `<div class="score-badge" aria-label="Match score ${app.match_score} out of 100"><strong>${app.match_score}</strong><span>/100</span></div>`;
    }
    h += `</header>`;
    if (busy) {
      h += `<div class="ai-panel__loading" aria-busy="true" aria-live="polite">
      <span class="loading-spinner" aria-hidden="true"></span>
      <div><strong>${app.ai_status === "pending" ? "Preparing analysis" : "Analysing candidate"}</strong><p>This usually takes a few seconds.</p></div></div>`;
    } else {
      h += `<div class="ai-panel__content">`;
      if (app.ai_status === "failed") {
        h += `<div class="ai-alert" role="alert"><strong>AI summary unavailable</strong>${app.ai_error ? `<span>${esc(app.ai_error)}</span>` : ""}<p>The score shown is based on skills and experience only.</p></div>`;
      } else if (app.ai_summary) {
        h += `<p class="ai-panel__summary">${esc(app.ai_summary)}</p>`;
      }
      h += `<div class="skills-grid">
        <section class="skill-group"><h3>Matched skills</h3><div class="skill-list">${
          app.matched_skills.length ? app.matched_skills.map((s) => `<span class="skill-chip skill-chip--matched">\u2713 ${esc(s)}</span>`).join("") : `<span class="skill-empty">No direct matches found</span>`
        }</div></section>
        <section class="skill-group"><h3>Skills to explore</h3><div class="skill-list">${
          app.missing_skills.length ? app.missing_skills.map((s) => `<span class="skill-chip skill-chip--missing">${esc(s)}</span>`).join("") : `<span class="skill-empty">No notable gaps identified</span>`
        }</div></section></div></div>
    <footer class="ai-panel__footer"><small>AI helps prioritise review; it must not make hiring decisions.</small>
      <button type="button" class="rescore-button" data-rescore>Re-score assessment</button></footer>`;
    }
    return h + `</article>`;
  }

  function mountAIPanel(host, app) {
    function render() {
      host.innerHTML = aiPanelHTML(app);
      const btn = host.querySelector("[data-rescore]");
      if (btn) btn.addEventListener("click", () => {
        if (!confirm("Re-run AI scoring? This uses one Groq call.")) return;
        app.ai_status = "processing"; DB.save(); render();
      });
      // hx-trigger="every 3s" while pending / processing
      if (app.ai_status === "pending" || app.ai_status === "processing") {
        setTimeout(() => {
          if (app.ai_status === "pending") app.ai_status = "processing";
          else scoreApplication(app);
          DB.save(); render();
        }, 3000);
      }
    }
    render();
  }

  /* ------------------------------------------------------------------ */
  /* Job list (job_list.html + _job_cards.html)                          */
  /* ------------------------------------------------------------------ */
  function jobCardsHTML(p) {
    let h = `<section id="job-results" class="job-results" aria-label="Available jobs" aria-live="polite"><div class="job-grid">`;
    if (!p.items.length) {
      h += `<div class="empty-state"><strong>No jobs found</strong><span>Try changing your search terms or clearing your filters.</span></div>`;
    }
    p.items.forEach((job) => {
      h += `<article class="job-card">
        <header class="job-card__header">
          <p class="job-card__company"><span aria-hidden="true">\u25c6</span>${esc(job.company_name)}</p>
          <h2 class="job-card__title"><a href="${L.job(job.id)}">${esc(job.title)}</a></h2>
        </header>
        <div class="job-card__meta" aria-label="Job details"><span>${esc(DB.label(DB.JOB_TYPES, job.job_type))}</span><span aria-hidden="true">\u2022</span><span>${esc(where(job))}</span></div>`;
      if (job.required_skills.length) {
        h += `<div class="job-card__skills" aria-label="Required skills">${job.required_skills.slice(0, 6).map((s) => `<span class="skill-chip">${esc(s)}</span>`).join("")}${
          job.required_skills.length > 6 ? `<span class="skill-chip skill-chip--more">+${job.required_skills.length - 6} more</span>` : ""}</div>`;
      }
      h += `<footer class="job-card__footer"><a class="job-card__cta" href="${L.job(job.id)}">Explore role <span aria-hidden="true">\u2192</span></a></footer></article>`;
    });
    return h + `</div>${U.paginationHTML(p, "Job result pages")}</section>`;
  }

  function pageJobList() {
    const form = document.querySelector(".job-search__form");
    const host = document.getElementById("job-results-container");
    const typeSel = document.getElementById("job-type");
    typeSel.insertAdjacentHTML("beforeend", DB.JOB_TYPES.map((t) => `<option value="${t[0]}">${t[1]}</option>`).join(""));

    function applyStateToForm() {
      const q = queryObject();
      form.elements.q.value = q.q || "";
      form.elements.job_type.value = q.job_type || "";
      form.elements.remote.checked = q.remote === "1";
    }

    function render() {
      const q = queryObject();
      const term = (q.q || "").trim().toLowerCase();
      let jobs = DB.db.jobs.filter(isAccepting);
      if (term) {
        jobs = jobs.filter((j) =>
          j.title.toLowerCase().includes(term) || j.company_name.toLowerCase().includes(term) ||
          j.description.toLowerCase().includes(term) || j.required_skills.indexOf(term) !== -1);
      }
      if (q.job_type) jobs = jobs.filter((j) => j.job_type === q.job_type);
      if (q.remote === "1") jobs = jobs.filter((j) => j.is_remote);
      jobs.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      const p = U.paginate(jobs, parseInt(q.page, 10) || 1, 10);
      host.innerHTML = jobCardsHTML(p);
      host.querySelectorAll("[data-page]").forEach((a) => a.addEventListener("click", (e) => {
        e.preventDefault();
        pushQuery(form, Number(a.dataset.page));
        render();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }));
    }

    const update = debounce(() => { pushQuery(form, 1); render(); }, 400);
    form.addEventListener("input", update);
    form.addEventListener("change", update);
    form.addEventListener("submit", (e) => { e.preventDefault(); pushQuery(form, 1); render(); });
    window.addEventListener("popstate", () => { applyStateToForm(); render(); });
    applyStateToForm();
    render();
  }

  /* ------------------------------------------------------------------ */
  /* Auth                                                                */
  /* ------------------------------------------------------------------ */
  const roleHome = (u) => (u.role === "recruiter" ? L.dashboard : L.jobList);

  function pageLogin() {
    const u0 = DB.currentUser();
    if (u0) { location.replace(roleHome(u0)); return; }
    const form = document.getElementById("login-form");
    const fieldsHost = document.getElementById("form-fields");
    const next = U.param("next");
    const base = [
      { name: "username", label: "Email address", type: "email", required: true, autocomplete: "email", attrs: " autofocus" },
      { name: "password", label: "Password", type: "password", required: true, autocomplete: "current-password" }
    ];
    function render(values, errors) {
      const fields = base.map((f) => Object.assign({}, f, { value: values ? values[f.name] : "" }));
      fieldsHost.innerHTML = U.fieldsHTML(fields, errors);
    }
    render();
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = U.formValues(form);
      const user = DB.userByEmail(v.username);
      if (!user || user.password !== v.password) {
        render({ username: v.username }, ["Please enter a correct email address and password. Note that both fields may be case-sensitive."]);
        return;
      }
      DB.login(user);
      const safeNext = next && /^[\w\-./?=&%]+$/.test(next) && !/^\/\//.test(next) ? next : roleHome(user);
      location.href = safeNext;
    });
    const hint = document.getElementById("demo-hint");
    if (hint) hint.addEventListener("click", (e) => {
      const b = e.target.closest("[data-email]");
      if (!b) return;
      render({ username: b.dataset.email, password: "demo1234" });
    });
  }

  const COMMON_PW = ["password", "password1", "12345678", "123456789", "qwerty123", "iloveyou", "11111111", "abc12345", "letmein1"];

  function pageRegister() {
    const u0 = DB.currentUser();
    if (u0) { location.replace(roleHome(u0)); return; }
    const form = document.getElementById("register-form");
    const fieldsHost = document.getElementById("form-fields");
    const base = [
      { name: "email", label: "Email address", type: "email", required: true, autocomplete: "email" },
      { name: "first_name", label: "First name", type: "text", required: true, maxlength: 150 },
      { name: "last_name", label: "Last name", type: "text", required: true, maxlength: 150 },
      { name: "role", label: "Role", type: "select", required: true, options: [["recruiter", "Recruiter"], ["candidate", "Candidate"]], value: "candidate" },
      { name: "company_name", label: "Company name", type: "text", maxlength: 150, help: "Required for recruiters." },
      { name: "password1", label: "Password", type: "password", required: true, autocomplete: "new-password",
        help: "<ul><li>Your password can\u2019t be too similar to your other personal information.</li><li>Your password must contain at least 8 characters.</li><li>Your password can\u2019t be a commonly used password.</li><li>Your password can\u2019t be entirely numeric.</li></ul>" },
      { name: "password2", label: "Password confirmation", type: "password", required: true, autocomplete: "new-password",
        help: "Enter the same password as before, for verification." }
    ];
    function render(values, errors, nonField) {
      const fields = base.map((f) => Object.assign({}, f, {
        value: values && values[f.name] !== undefined ? values[f.name] : f.value,
        errors: errors ? errors[f.name] : null
      }));
      fieldsHost.innerHTML = U.fieldsHTML(fields, nonField);
    }
    render();
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = U.formValues(form);
      const err = {};
      const add = (k, m) => { (err[k] = err[k] || []).push(m); };
      v.email = (v.email || "").trim().toLowerCase();
      if (!v.email) add("email", "This field is required.");
      else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) add("email", "Enter a valid email address.");
      else if (DB.userByEmail(v.email)) add("email", "User with this Email address already exists.");
      if (!v.first_name.trim()) add("first_name", "This field is required.");
      if (!v.last_name.trim()) add("last_name", "This field is required.");
      if (v.role === "recruiter" && !v.company_name.trim()) add("company_name", "Recruiters must provide a company name.");
      if (!v.password1) add("password1", "This field is required.");
      if (!v.password2) add("password2", "This field is required.");
      if (v.password1 && v.password2 && v.password1 !== v.password2) add("password2", "The two password fields didn\u2019t match.");
      if (v.password1 && !err.password2) {
        if (v.password1.length < 8) add("password2", "This password is too short. It must contain at least 8 characters.");
        if (COMMON_PW.indexOf(v.password1.toLowerCase()) !== -1) add("password2", "This password is too common.");
        if (/^\d+$/.test(v.password1)) add("password2", "This password is entirely numeric.");
        if (v.email && v.password1.toLowerCase() === v.email.split("@")[0]) add("password2", "The password is too similar to the email address.");
      }
      if (Object.keys(err).length) { render(v, err); return; }
      const user = {
        id: DB.nextId("user"), email: v.email, password: v.password1, first_name: v.first_name.trim(), last_name: v.last_name.trim(),
        role: v.role, company_name: v.role === "recruiter" ? v.company_name.trim() : "", phone: ""
      };
      DB.db.users.push(user); DB.save(); DB.login(user);
      DB.flash("success", "Welcome, " + user.first_name + "!");
      location.href = roleHome(user);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Job detail (job_detail.html)                                        */
  /* ------------------------------------------------------------------ */
  function pageJobDetail() {
    const root = document.querySelector("main");
    const job = DB.job(U.numParam("id"));
    const user = DB.currentUser();
    const owner = user && user.role === "recruiter" && job && job.recruiter_id === user.id;
    if (!job || (job.status !== "open" && !owner)) { U.notFound(root, "Job"); document.title = "Job not found"; return; }
    document.title = job.title;
    const hasApplied = user && user.role === "candidate" &&
      DB.db.applications.some((a) => a.job_id === job.id && a.candidate_id === user.id);

    let footer = "";
    if (owner) {
      footer = `<div class="job-detail__owner-actions"><a class="secondary" href="${L.jobEdit(job.id)}">Edit posting</a><a class="outline" href="${L.applicants(job.id)}">View applicants</a></div>`;
    } else if (user && user.role === "candidate") {
      if (hasApplied) {
        footer = `<div class="job-detail__application-status"><span class="badge badge-submitted">Application submitted</span><a href="${L.myApplications}">View my applications <span aria-hidden="true">\u2192</span></a></div>`;
      } else if (isAccepting(job)) {
        footer = `<a class="job-detail__apply-button" href="${L.apply(job.id)}">Apply for this role <span aria-hidden="true">\u2192</span></a>`;
      } else {
        footer = `<div class="job-detail__application-status"><span class="badge badge-closed">Applications closed</span><span>This role is not currently accepting applications.</span></div>`;
      }
    } else if (!user) {
      footer = `<div class="job-detail__login-cta"><div><strong>Interested in this role?</strong><span>Log in or create an account to submit your application.</span></div>
        <a class="job-detail__apply-button" href="${L.login}?next=${encodeURIComponent(L.job(job.id))}">Log in to apply <span aria-hidden="true">\u2192</span></a></div>`;
    }

    root.innerHTML = `<a class="back-link" href="${L.jobList}"><span aria-hidden="true">\u2190</span> Browse all jobs</a>
    <article class="job-detail__card">
      <header class="job-detail__header"><div>
        <p class="page-eyebrow">${esc(job.company_name)}</p>
        <h1>${esc(job.title)}</h1>
        <div class="job-detail__meta" aria-label="Job details"><span>${esc(DB.label(DB.JOB_TYPES, job.job_type))}</span><span aria-hidden="true">\u2022</span><span>${esc(where(job))}</span>
          ${job.status !== "open" ? U.badge(job.status, DB.label(DB.JOB_STATUS, job.status)) : ""}</div></div>
        ${job.deadline ? `<aside class="job-detail__deadline"><span>Apply by</span><time datetime="${esc(job.deadline)}">${U.dMonthDY(job.deadline + "T00:00:00")}</time></aside>` : ""}
      </header>
      <section class="job-detail__overview" aria-label="Role overview">
        <div class="job-detail__experience"><span class="job-detail__overview-label">Experience</span><strong>${job.min_experience_years}+ years</strong></div>
        ${job.required_skills.length ? `<div class="job-detail__skills"><span class="job-detail__overview-label">Required skills</span><div class="skill-list">${job.required_skills.map((s) => `<span class="skill-chip">${esc(s)}</span>`).join("")}</div></div>` : ""}
      </section>
      <section class="job-detail__description" aria-labelledby="job-description-title"><h2 id="job-description-title">About the role</h2><div>${U.linebreaks(job.description)}</div></section>
      <footer class="job-detail__footer">${footer}</footer>
    </article>`;
  }

  /* ------------------------------------------------------------------ */
  /* Apply (apply.html)                                                  */
  /* ------------------------------------------------------------------ */
  function pageApply() {
    const user = U.requireRole("candidate"); if (!user) return;
    const root = document.querySelector("main");
    const job = DB.job(U.numParam("id"));
    if (!job || job.status !== "open") { U.notFound(root, "Job"); return; }
    if (DB.db.applications.some((a) => a.job_id === job.id && a.candidate_id === user.id)) {
      DB.flash("info", "You have already applied to this job."); location.replace(L.myApplications); return;
    }
    if (!isAccepting(job)) { DB.flash("error", "This job is no longer accepting applications."); location.replace(L.job(job.id)); return; }
    document.title = "Apply \u00b7 " + job.title;

    const myResumes = DB.db.resumes.filter((r) => r.owner_id === user.id).sort((a, b) => (a.uploaded_at < b.uploaded_at ? 1 : -1));
    root.innerHTML = `<a class="back-link" href="${L.job(job.id)}"><span aria-hidden="true">\u2190</span> Back to job</a>
    <article class="application-form-card">
      <header class="application-form-card__header">
        <p class="page-eyebrow">Application</p><h1>Apply for ${esc(job.title)}</h1>
        <p class="application-form-card__company">${esc(job.company_name)}</p>
        <div class="application-form-card__meta"><span>${esc(DB.label(DB.JOB_TYPES, job.job_type))}</span><span aria-hidden="true">\u2022</span><span>${esc(where(job))}</span></div>
      </header>
      <form class="application-form" method="post" enctype="multipart/form-data" novalidate>
        <div id="form-fields"></div>
        <div class="form-actions"><button type="submit">Submit application</button><a class="secondary outline" href="${L.job(job.id)}">Cancel</a></div>
      </form></article>`;
    const form = root.querySelector("form");
    const host = form.querySelector("#form-fields");

    function fieldsFor(values, errors) {
      const f = [];
      if (myResumes.length) {
        f.push({ name: "resume", label: "Use a previous resume", type: "select",
          options: [["", "- Upload a new resume instead -"]].concat(myResumes.map((r) => [r.id, `${r.original_filename} (uploaded ${U.dMonthDY(r.uploaded_at).replace(/, (\d{4})$/, ", $1")})`])),
          value: values ? values.resume : "" });
      }
      f.push({ name: "new_resume", label: "Upload a PDF resume", type: "file", accept: "application/pdf",
        help: "PDF only, up to 5 MB. If you upload a file, it is used instead of the selection above." });
      f.push({ name: "cover_letter", label: "Cover letter", type: "textarea", rows: 6, maxlength: 5000, value: values ? values.cover_letter : "" });
      f.forEach((x) => { x.errors = errors ? errors[x.name] : null; });
      return f;
    }
    function render(values, errors, nonField) { host.innerHTML = U.fieldsHTML(fieldsFor(values, errors), nonField); }
    render();

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = U.formValues(form);
      const err = {}; const non = [];
      const file = v.new_resume;
      if (file) {
        if (!/\.pdf$/i.test(file.name)) (err.new_resume = err.new_resume || []).push("File extension \u201c" + (file.name.split(".").pop() || "") + "\u201d is not allowed. Allowed extensions are: pdf.");
        else if (file.size > 5 * 1024 * 1024) (err.new_resume = err.new_resume || []).push("Resume must be 5 MB or smaller.");
      }
      if (!isAccepting(DB.job(job.id))) non.push("This job is no longer accepting applications.");
      if (!Object.keys(err).length && !non.length && !v.resume && !file) non.push("Select a previous resume or upload a PDF.");
      if (Object.keys(err).length || non.length) { render({ resume: v.resume, cover_letter: v.cover_letter }, err, non); return; }

      let resumeId = v.resume ? Number(v.resume) : null;
      if (file) {
        const pool = ["python", "git", "sql", "communication", "javascript", "docker", "react", "aws"];
        const resume = {
          id: DB.nextId("resume"), owner_id: user.id, original_filename: file.name.slice(0, 255),
          file: "assets/resumes/resume-" + (1 + (DB.db.resumes.length % 2)) + ".pdf", uploaded_at: new Date().toISOString(),
          parse_status: "done", parse_error: "",
          parsed_data: {
            headline: "Candidate profile parsed from " + file.name,
            total_experience_years: 3,
            skills: pool.concat(job.required_skills.slice(0, Math.ceil(job.required_skills.length / 2))).map((s) => s.replace(/\b\w/g, (c) => c.toUpperCase())),
            experience: [{ title: "Software Engineer", company: "Previous Employer", start_date: "2021", end_date: "Present" }]
          }
        };
        DB.db.resumes.push(resume); resumeId = resume.id;
      }
      DB.db.applications.push({
        id: DB.nextId("application"), job_id: job.id, candidate_id: user.id, resume_id: resumeId, cover_letter: v.cover_letter || "",
        status: "applied", recruiter_notes: "", match_score: null, ai_summary: "", matched_skills: [], missing_skills: [],
        ai_status: "pending", ai_error: "", applied_at: new Date().toISOString()
      });
      DB.save();
      DB.flash("success", "Application submitted for \u201c" + job.title + "\u201d.");
      location.href = L.myApplications;
    });
  }

  /* ------------------------------------------------------------------ */
  /* My applications (my_applications.html + _application_row.html)     */
  /* ------------------------------------------------------------------ */
  const canWithdraw = (a) => a.status === "applied" || a.status === "screening";

  function myAppRowHTML(app) {
    const job = DB.job(app.job_id); const resume = DB.resume(app.resume_id);
    let status = `<span class="badge badge-${esc(app.status)}">${esc(DB.label(DB.APP_STATUS, app.status))}</span>`;
    DB.db.interviews.filter((i) => i.application_id === app.id).sort((a, b) => (a.scheduled_at < b.scheduled_at ? -1 : 1)).forEach((iv) => {
      if (iv.status !== "scheduled") return;
      const isLink = /^https?:\/\//.test(iv.location);
      status += `<div class="interview-details"><span class="interview-details__label">Upcoming interview</span>
        <time datetime="${esc(iv.scheduled_at)}">${U.dMonthDHi(iv.scheduled_at)}</time>
        <span class="interview-details__mode">${esc(DB.label(DB.INTERVIEW_MODES, iv.mode))}</span>
        ${isLink ? `<a class="interview-details__join" href="${esc(iv.location)}" target="_blank" rel="noopener noreferrer">Join <span class="sr-only">interview</span> \u2197</a>` :
          iv.location ? `<span class="interview-details__location">${esc(iv.location)}</span>` : ""}</div>`;
    });
    return `<tr id="app-${app.id}" class="application-row application-row--${esc(app.status)}">
      <td class="application-row__job">${job.status === "open" ? `<a class="job-link" href="${L.job(job.id)}">${esc(job.title)}</a>` : `<span class="job-title">${esc(job.title)}</span>`}<small class="job-company">${esc(job.company_name)}</small></td>
      <td class="application-row__status">${status}</td>
      <td class="application-row__date"><time datetime="${esc(app.applied_at)}">${U.dMonthDY(app.applied_at)}</time></td>
      <td class="application-row__resume"><a class="resume-link" href="${esc(resume.file)}" target="_blank" rel="noopener">${esc(resume.original_filename)} <span class="sr-only">(opens r\u00e9sum\u00e9)</span></a></td>
      <td class="application-row__actions">${canWithdraw(app) ? `<button type="button" class="withdraw-button" data-withdraw="${app.id}">Withdraw</button>` : `<span class="sr-only">No available actions</span>`}</td></tr>`;
  }

  function pageMyApplications() {
    const user = U.requireRole("candidate"); if (!user) return;
    const apps = DB.db.applications.filter((a) => a.candidate_id === user.id).sort((a, b) => (a.applied_at < b.applied_at ? 1 : -1));
    document.getElementById("app-count").textContent = apps.length + " application" + U.plural(apps.length);
    const body = document.getElementById("app-rows");
    body.innerHTML = apps.length ? apps.map(myAppRowHTML).join("") :
      `<tr class="my-applications-table__empty-row"><td colspan="5"><div class="empty-state"><strong>No applications yet</strong><span>Find a role that suits you and submit your first application.</span><a href="${L.jobList}">Browse open jobs <span aria-hidden="true">\u2192</span></a></div></td></tr>`;
    body.addEventListener("click", (e) => {
      const b = e.target.closest("[data-withdraw]"); if (!b) return;
      if (!confirm("Withdraw this application?")) return;
      const id = Number(b.dataset.withdraw);
      DB.db.applications = DB.db.applications.filter((a) => a.id !== id);
      DB.db.interviews = DB.db.interviews.filter((i) => i.application_id !== id);
      DB.save(); DB.flash("success", "Application withdrawn."); location.reload();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Recruiter: dashboard                                                */
  /* ------------------------------------------------------------------ */
  function pageDashboard() {
    const user = U.requireRole("recruiter"); if (!user) return;
    const myJobs = DB.db.jobs.filter((j) => j.recruiter_id === user.id).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    const ids = myJobs.map((j) => j.id);
    const apps = DB.db.applications.filter((a) => ids.indexOf(a.job_id) !== -1);
    const now = Date.now();
    const scored = apps.filter((a) => a.match_score !== null && a.match_score !== undefined);
    const avg = (list) => (list.length ? Math.round(list.reduce((s, a) => s + a.match_score, 0) / list.length) : null);
    const totals = {
      total: apps.length,
      last_30: apps.filter((a) => now - new Date(a.applied_at).getTime() <= 30 * 864e5).length,
      avg_score: avg(scored), strong: apps.filter((a) => a.match_score >= 75).length
    };
    const stages = DB.APP_STATUS.map((s) => ({ label: s[1], count: apps.filter((a) => a.status === s[0]).length }));
    const interviews = DB.db.interviews
      .filter((i) => i.status === "scheduled" && new Date(i.scheduled_at).getTime() >= now && apps.some((a) => a.id === i.application_id))
      .sort((a, b) => (a.scheduled_at < b.scheduled_at ? -1 : 1)).slice(0, 8);
    const gapCounter = {};
    apps.slice().sort((a, b) => (a.applied_at < b.applied_at ? 1 : -1)).slice(0, 500).forEach((a) => a.missing_skills.forEach((s) => { gapCounter[s] = (gapCounter[s] || 0) + 1; }));
    const gaps = Object.keys(gapCounter).map((k) => [k, gapCounter[k]]).sort((a, b) => b[1] - a[1]).slice(0, 8);

    const root = document.querySelector("main");
    const dash = (v) => (v === null ? "\u2014" : v);
    root.innerHTML = `<header class="dashboard__header"><div><p class="page-eyebrow">Recruitment overview</p><h1>Recruiter dashboard</h1><p>Track your hiring pipeline and focus on the next best action.</p></div>
      <a class="dashboard__action" href="${L.jobCreate}">Create job <span aria-hidden="true">+</span></a></header>
    <section class="stat-grid" aria-label="Application summary">
      <article class="stat-card"><span class="stat-card__icon" aria-hidden="true">\u2197</span><span class="stat-card__label">Total applications</span><strong class="stat-card__value">${totals.total}</strong></article>
      <article class="stat-card"><span class="stat-card__icon" aria-hidden="true">\u25f7</span><span class="stat-card__label">Last 30 days</span><strong class="stat-card__value">${totals.last_30}</strong></article>
      <article class="stat-card"><span class="stat-card__icon" aria-hidden="true">\u2726</span><span class="stat-card__label">Average match score</span><strong class="stat-card__value">${dash(totals.avg_score)}</strong></article>
      <article class="stat-card stat-card--highlight"><span class="stat-card__icon" aria-hidden="true">\u25ce</span><span class="stat-card__label">Strong matches</span><strong class="stat-card__value">${totals.strong}</strong><small>Scores of 75 or higher</small></article>
    </section>
    <section class="dashboard-grid">
      <article class="detail-card pipeline-card">
        <header class="detail-card__header"><div><p class="card-eyebrow">Hiring funnel</p><h2>Pipeline</h2></div><span class="pipeline-card__total">${totals.total} total</span></header>
        ${totals.total ? `<div class="pipeline-list">${stages.map((s) => `<div class="pipeline-item"><div class="pipeline-item__label"><span>${esc(s.label)}</span><strong>${s.count}</strong></div>
          <progress value="${s.count}" max="${totals.total}" aria-label="${esc(s.label)}: ${s.count} of ${totals.total} applications">${s.count} of ${totals.total}</progress></div>`).join("")}</div>` :
          `<div class="empty-state"><strong>No applications yet</strong><span>Applications will appear here as candidates apply.</span></div>`}
      </article>
      <article class="detail-card interviews-card">
        <header class="detail-card__header"><div><p class="card-eyebrow">Coming up</p><h2>Upcoming interviews</h2></div></header>
        <div class="upcoming-interviews">${interviews.length ? interviews.map((iv) => {
          const a = DB.application(iv.application_id);
          return `<a class="upcoming-interview" href="${L.application(a.id)}"><div class="upcoming-interview__date"><time datetime="${esc(iv.scheduled_at)}"><strong>${U.dDay(iv.scheduled_at)}</strong><span>${U.dMon(iv.scheduled_at)}</span></time></div>
            <div><strong>${esc(U.fullName(DB.user(a.candidate_id)))}</strong><span>${esc(DB.job(a.job_id).title)}</span></div>
            <time class="upcoming-interview__time" datetime="${esc(iv.scheduled_at)}">${U.dHi(iv.scheduled_at)}</time></a>`;
        }).join("") : `<div class="empty-state"><strong>Nothing scheduled</strong><span>Your upcoming interviews will appear here.</span></div>`}</div>
      </article>
    </section>
    <article class="detail-card jobs-overview">
      <header class="detail-card__header"><div><p class="card-eyebrow">Posting performance</p><h2>Jobs</h2></div><a class="text-link" href="${L.jobManage}">Manage postings <span aria-hidden="true">\u2192</span></a></header>
      <figure class="dashboard-table-wrapper"><table class="dashboard-table"><caption class="sr-only">Job posting performance</caption>
        <thead><tr><th scope="col">Job</th><th scope="col">Status</th><th scope="col">Applicants</th><th scope="col">New</th><th scope="col">Average score</th></tr></thead>
        <tbody>${myJobs.length ? myJobs.map((j) => {
          const ja = apps.filter((a) => a.job_id === j.id);
          return `<tr><td><a href="${L.applicants(j.id)}">${esc(j.title)}</a></td><td>${U.badge(j.status, DB.label(DB.JOB_STATUS, j.status))}</td><td>${ja.length}</td><td>${ja.filter((a) => a.status === "applied").length}</td><td>${dash(avg(ja.filter((a) => a.match_score !== null && a.match_score !== undefined)))}</td></tr>`;
        }).join("") : `<tr class="dashboard-table__empty-row"><td colspan="5"><div class="empty-state"><strong>No jobs yet</strong><span>Create your first job posting to start hiring.</span></div></td></tr>`}</tbody></table></figure>
    </article>
    ${gaps.length ? `<article class="detail-card skills-gap-card"><header class="detail-card__header"><div><p class="card-eyebrow">Candidate insights</p><h2>Common skill gaps</h2></div></header>
      <p class="skills-gap-card__intro">Skills frequently missing among applicants across your open roles.</p>
      <div class="skill-list">${gaps.map((g) => `<span class="skill-chip skill-chip--missing">${esc(g[0])} <strong>${g[1]}</strong></span>`).join("")}</div></article>` : ""}`;
  }

  /* ------------------------------------------------------------------ */
  /* Recruiter: manage postings                                          */
  /* ------------------------------------------------------------------ */
  function manageRowHTML(job) {
    const n = DB.db.applications.filter((a) => a.job_id === job.id).length;
    const toggle = job.status === "open" ? "Close" : job.status === "draft" ? "Publish" : "Reopen";
    return `<tr id="job-${job.id}" class="job-row job-row--${esc(job.status)}">
      <td class="job-row__title"><a class="job-title-link" href="${L.job(job.id)}">${esc(job.title)}</a></td>
      <td class="job-row__status">${U.badge(job.status, DB.label(DB.JOB_STATUS, job.status))}</td>
      <td class="job-row__applicants"><a class="applicants-link" href="${L.applicants(job.id)}" aria-label="View ${n} applicant${U.plural(n)} for ${esc(job.title)}"><strong>${n}</strong> applicant${U.plural(n)}</a></td>
      <td class="job-row__date"><time datetime="${esc(job.created_at)}">${U.dMonthDY(job.created_at)}</time></td>
      <td class="job-row__actions"><div class="action-links"><a href="${L.jobEdit(job.id)}">Edit</a>
        <button type="button" class="action-links__toggle" data-toggle="${job.id}">${toggle}</button>
        <a class="action-links__delete" href="${L.jobDelete(job.id)}">Delete</a></div></td></tr>`;
  }

  function pageJobManage() {
    const user = U.requireRole("recruiter"); if (!user) return;
    const eyebrow = document.getElementById("company-eyebrow");
    if (eyebrow) eyebrow.textContent = user.company_name;
    const jobs = DB.db.jobs.filter((j) => j.recruiter_id === user.id).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    document.getElementById("job-count").textContent = jobs.length + " posting" + U.plural(jobs.length);
    const body = document.getElementById("job-rows");
    body.innerHTML = jobs.length ? jobs.map(manageRowHTML).join("") :
      `<tr class="job-manage-table__empty-row"><td colspan="5"><div class="empty-state"><strong>You have not posted any jobs yet.</strong><span>Create your first role to begin receiving applications.</span><a href="${L.jobCreate}">Create a job <span aria-hidden="true">\u2192</span></a></div></td></tr>`;
    body.addEventListener("click", (e) => {
      const b = e.target.closest("[data-toggle]"); if (!b) return;
      const job = DB.job(b.dataset.toggle);
      job.status = job.status === "open" ? "closed" : "open";
      DB.save();
      document.getElementById("job-" + job.id).outerHTML = manageRowHTML(job);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Recruiter: create / edit job (job_form.html)                        */
  /* ------------------------------------------------------------------ */
  function pageJobForm() {
    const user = U.requireRole("recruiter"); if (!user) return;
    const root = document.querySelector("main");
    const id = U.numParam("id");
    const job = id ? DB.job(id) : null;
    if (id && (!job || job.recruiter_id !== user.id)) { U.notFound(root, "Job"); return; }
    document.title = job ? "Edit " + job.title : "Post a new job";

    root.innerHTML = `<a class="back-link" href="${L.jobManage}"><span aria-hidden="true">\u2190</span> Back to postings</a>
    <article class="job-form-card"><header class="job-form-card__header">
      <p class="page-eyebrow">${job ? "Job posting" : "New opportunity"}</p>
      <h1>${job ? "Edit \u201c" + esc(job.title) + "\u201d" : "Post a new job"}</h1>
      <p>${job ? "Update this posting and save your changes when you are ready." : "Add the details candidates need to decide whether this role is right for them."}</p></header>
      <form class="job-form" method="post" novalidate><div id="form-fields"></div>
        <div class="form-actions"><button type="submit">${job ? "Save changes" : "Publish job"}</button><a class="secondary outline" href="${L.jobManage}">Cancel</a></div></form></article>`;
    const form = root.querySelector("form"); const host = form.querySelector("#form-fields");

    const init = job ? { title: job.title, company_name: job.company_name, location: job.location, is_remote: job.is_remote, job_type: job.job_type,
      description: job.description, required_skills: job.required_skills.join(", "), min_experience_years: job.min_experience_years, deadline: job.deadline || "", status: job.status }
      : { title: "", company_name: user.company_name, location: "", is_remote: false, job_type: "full_time", description: "", required_skills: "", min_experience_years: 0, deadline: "", status: "open" };

    function render(values, errors) {
      const v = values || init;
      const defs = [
        { name: "title", label: "Title", type: "text", required: true, maxlength: 200 },
        { name: "company_name", label: "Company name", type: "text", required: true, maxlength: 150 },
        { name: "location", label: "Location", type: "text", maxlength: 150 },
        { name: "is_remote", label: "Is remote", type: "checkbox" },
        { name: "job_type", label: "Job type", type: "select", required: true, options: DB.JOB_TYPES },
        { name: "description", label: "Description", type: "textarea", rows: 10, required: true, help: "Full job description; fed to the AI matcher." },
        { name: "required_skills", label: "Required skills", type: "text", help: "Comma-separated, e.g. Python, Django, PostgreSQL" },
        { name: "min_experience_years", label: "Min experience years", type: "number", min: 0, required: true },
        { name: "deadline", label: "Deadline", type: "date" },
        { name: "status", label: "Status", type: "select", required: true, options: DB.JOB_STATUS }
      ];
      defs.forEach((f) => { f.value = v[f.name]; f.errors = errors ? errors[f.name] : null; });
      host.innerHTML = U.fieldsHTML(defs);
    }
    render();

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = U.formValues(form); const err = {};
      const add = (k, m) => { (err[k] = err[k] || []).push(m); };
      ["title", "company_name", "description"].forEach((k) => { if (!String(v[k]).trim()) add(k, "This field is required."); });
      const minExp = parseInt(v.min_experience_years, 10);
      if (isNaN(minExp) || minExp < 0) add("min_experience_years", "Ensure this value is greater than or equal to 0.");
      const today = new Date().toISOString().slice(0, 10);
      if (v.deadline && v.deadline < today && (!job || v.deadline !== job.deadline)) add("deadline", "Deadline cannot be in the past.");
      if (Object.keys(err).length) { render(v, err); return; }
      const skills = Array.from(new Set(v.required_skills.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean))).sort();
      const data = { title: v.title.trim(), company_name: v.company_name.trim(), location: v.location.trim(), is_remote: v.is_remote, job_type: v.job_type,
        description: v.description, required_skills: skills, min_experience_years: minExp, deadline: v.deadline || null, status: v.status };
      if (job) { Object.assign(job, data); DB.flash("success", "Job updated."); }
      else { DB.db.jobs.push(Object.assign({ id: DB.nextId("job"), recruiter_id: user.id, created_at: new Date().toISOString() }, data)); DB.flash("success", "Job posted."); }
      DB.save();
      location.href = L.jobManage;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Recruiter: delete job (job_confirm_delete.html)                     */
  /* ------------------------------------------------------------------ */
  function pageJobDelete() {
    const user = U.requireRole("recruiter"); if (!user) return;
    const root = document.querySelector("main");
    const job = DB.job(U.numParam("id"));
    if (!job || job.recruiter_id !== user.id) { U.notFound(root, "Job"); return; }
    document.title = "Delete " + job.title;
    root.innerHTML = `<a class="back-link" href="${L.jobManage}"><span aria-hidden="true">\u2190</span> Back to postings</a>
    <article class="confirmation-card confirmation-card--danger"><div class="confirmation-card__icon" aria-hidden="true">!</div>
      <header><p class="page-eyebrow">Permanent action</p><h1>Delete \u201c${esc(job.title)}\u201d?</h1></header>
      <div class="confirmation-card__message"><p>This will permanently delete the job and <strong>all applications associated with it</strong>.</p><p>This action cannot be undone.</p></div>
      <aside class="confirmation-card__alternative"><strong>Want to stop accepting applications?</strong><span>Close the job instead. You can reopen it later and retain its applicant history.</span></aside>
      <form class="confirmation-card__actions" method="post"><button type="submit" class="contrast">Yes, permanently delete job</button><a class="secondary outline" href="${L.jobManage}">Cancel and keep job</a></form></article>`;
    root.querySelector("form").addEventListener("submit", (e) => {
      e.preventDefault();
      const appIds = DB.db.applications.filter((a) => a.job_id === job.id).map((a) => a.id);
      DB.db.applications = DB.db.applications.filter((a) => a.job_id !== job.id);
      DB.db.interviews = DB.db.interviews.filter((i) => appIds.indexOf(i.application_id) === -1);
      DB.db.jobs = DB.db.jobs.filter((j) => j.id !== job.id);
      DB.save(); DB.flash("success", "Job deleted."); location.href = L.jobManage;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Recruiter: applicants (job_applicants.html + rows)                  */
  /* ------------------------------------------------------------------ */
  function applicantRowHTML(app) {
    const c = DB.user(app.candidate_id); const name = U.fullName(c);
    const has = app.match_score !== null && app.match_score !== undefined;
    const cls = !has ? "" : app.match_score >= 75 ? "high" : app.match_score < 40 ? "low" : "medium";
    const busy = app.ai_status === "pending" || app.ai_status === "processing";
    return `<tr id="app-${app.id}" class="application-row application-row--${esc(app.status)}">
      <td class="application-row__candidate"><a class="candidate-link" href="${L.application(app.id)}">${esc(name)}</a><small class="candidate-email">${esc(c.email)}</small></td>
      <td class="application-row__score">${has ? `<span class="score ${cls}" aria-label="Match score: ${app.match_score} out of 100">${app.match_score}<small>/100</small></span>` : `<span class="score score--unavailable">\u2014</span>`}
        ${busy ? `<small class="score-status score-status--processing" aria-live="polite"><span aria-hidden="true">\u25cc</span> Scoring\u2026</small>` : app.ai_status === "failed" ? `<small class="score-status score-status--failed">AI assessment incomplete</small>` : ""}</td>
      <td class="application-row__status"><label class="sr-only" for="status-${app.id}">Update status for ${esc(name)}</label>
        <select id="status-${app.id}" name="status" data-status="${app.id}">${DB.APP_STATUS.map((s) => `<option value="${s[0]}"${app.status === s[0] ? " selected" : ""}>${s[1]}</option>`).join("")}</select></td>
      <td class="application-row__date"><time datetime="${esc(app.applied_at)}">${U.dMonthDY(app.applied_at)}</time></td>
      <td class="application-row__resume"><a class="resume-link" href="${esc(DB.resume(app.resume_id).file)}" target="_blank" rel="noopener" aria-label="Open r\u00e9sum\u00e9 PDF for ${esc(name)}">View PDF</a></td></tr>`;
  }

  function pageJobApplicants() {
    const user = U.requireRole("recruiter"); if (!user) return;
    const root = document.querySelector("main");
    const job = DB.job(U.numParam("id"));
    if (!job || job.recruiter_id !== user.id) { U.notFound(root, "Job"); return; }
    document.title = "Applicants \u00b7 " + job.title;
    document.getElementById("job-title").textContent = job.title;
    document.getElementById("job-link").href = L.job(job.id);
    document.getElementById("applicant-status").insertAdjacentHTML("beforeend",
      DB.APP_STATUS.map((s) => `<option value="${s[0]}">${s[1]}</option>`).join(""));

    const form = document.querySelector(".applicant-filters");
    const host = document.getElementById("results");
    const idQs = "id=" + job.id;

    function applyStateToForm() {
      const q = queryObject();
      ["q", "skills", "status", "min_score", "sort"].forEach((k) => { form.elements[k].value = q[k] || ""; });
    }

    function render() {
      const q = queryObject();
      let list = DB.db.applications.filter((a) => a.job_id === job.id);
      const term = (q.q || "").trim().toLowerCase();
      if (term) list = list.filter((a) => { const c = DB.user(a.candidate_id); return (U.fullName(c) + " " + c.email).toLowerCase().includes(term); });
      const skills = (q.skills || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
      if (skills.length) {
        list = list.filter((a) => {
          const have = ((DB.resume(a.resume_id).parsed_data.skills) || []).map((s) => s.toLowerCase());
          return skills.every((s) => have.indexOf(s) !== -1);
        });
      }
      if (q.status) list = list.filter((a) => a.status === q.status);
      if (q.min_score !== undefined && q.min_score !== "") list = list.filter((a) => a.match_score !== null && a.match_score >= Number(q.min_score));
      if (q.sort === "newest") list.sort((a, b) => (a.applied_at < b.applied_at ? 1 : -1));
      else list.sort((a, b) => ((b.match_score === null ? -1 : b.match_score) - (a.match_score === null ? -1 : a.match_score)) || (a.applied_at < b.applied_at ? 1 : -1));
      const p = U.paginate(list, parseInt(q.page, 10) || 1, 20);

      host.innerHTML = `<section id="results-inner" class="applicant-results" aria-label="Applicant results" aria-live="polite">
        <figure class="applicant-table-wrapper"><table class="applicant-table"><caption class="sr-only">Applicants matching the current filters</caption>
          <thead><tr><th scope="col">Candidate</th><th scope="col">Match score</th><th scope="col">Status</th><th scope="col">Applied</th><th scope="col"><span class="sr-only">Resume</span></th></tr></thead>
          <tbody>${p.items.length ? p.items.map(applicantRowHTML).join("") :
            `<tr class="applicant-table__empty-row"><td colspan="5"><div class="empty-state"><strong>No applicants found</strong><span>Try adjusting or clearing your current filters.</span></div></td></tr>`}</tbody></table></figure>
        ${U.paginationHTML(p, "Applicant result pages", "html")}</section>`;
      host.querySelectorAll("[data-page]").forEach((a) => a.addEventListener("click", (e) => {
        e.preventDefault(); pushQuery(form, Number(a.dataset.page), idQs); render();
      }));
      host.querySelectorAll("[data-status]").forEach((sel) => sel.addEventListener("change", () => {
        const app = DB.application(sel.dataset.status);
        app.status = sel.value; DB.save();
        document.getElementById("app-" + app.id).outerHTML = applicantRowHTML(app);
        // re-bind the replaced row's select
        const fresh = document.getElementById("status-" + app.id);
        fresh.addEventListener("change", () => { app.status = fresh.value; DB.save(); document.getElementById("app-" + app.id).outerHTML = applicantRowHTML(app); render(); });
      }));
    }

    const update = debounce(() => { pushQuery(form, 1, idQs); render(); }, 400);
    form.addEventListener("input", update);
    form.addEventListener("change", update);
    form.addEventListener("submit", (e) => { e.preventDefault(); pushQuery(form, 1, idQs); render(); });
    window.addEventListener("popstate", () => { applyStateToForm(); render(); });
    applyStateToForm();
    render();
  }

  /* ------------------------------------------------------------------ */
  /* Recruiter: application detail (application_detail.html)             */
  /* ------------------------------------------------------------------ */
  function pageApplicationDetail() {
    const user = U.requireRole("recruiter"); if (!user) return;
    const root = document.querySelector("main");
    const app = DB.application(U.numParam("id"));
    const job = app && DB.job(app.job_id);
    if (!app || job.recruiter_id !== user.id) { U.notFound(root, "Application"); return; }
    const cand = DB.user(app.candidate_id); const resume = DB.resume(app.resume_id);
    document.title = U.fullName(cand) + " \u00b7 " + job.title;
    const p = resume.parsed_data && Object.keys(resume.parsed_data).length ? resume.parsed_data : null;
    let interviewValues = null; let interviewErrors = null;

    const interviewFieldDefs = () => [
      { name: "scheduled_at", label: "Scheduled at", type: "datetime-local", required: true },
      { name: "duration_minutes", label: "Duration minutes", type: "number", required: true, min: 15 },
      { name: "mode", label: "Mode", type: "select", required: true, options: DB.INTERVIEW_MODES },
      { name: "location", label: "Location", type: "text", maxlength: 300, help: "Meeting link or address." },
      { name: "notes", label: "Notes", type: "textarea", rows: 2, help: "Internal. Never shown to the candidate." }
    ].map((f) => Object.assign(f, {
      value: interviewValues ? interviewValues[f.name] : (f.name === "duration_minutes" ? 45 : f.name === "mode" ? "video" : ""),
      errors: interviewErrors ? interviewErrors[f.name] : null
    }));

    function render() {
      const interviews = DB.db.interviews.filter((i) => i.application_id === app.id).sort((a, b) => (a.scheduled_at < b.scheduled_at ? -1 : 1));
      root.innerHTML = `<a class="back-link" href="${L.applicants(job.id)}"><span aria-hidden="true">\u2190</span> All applicants</a>
      <header class="application-detail__header"><div>
        <p class="page-eyebrow">Application</p>
        <h1>${esc(U.fullName(cand))} ${U.badge(app.status, DB.label(DB.APP_STATUS, app.status))}</h1>
        <p class="application-detail__contact"><a href="mailto:${esc(cand.email)}">${esc(cand.email)}</a>
          ${cand.phone ? `<span aria-hidden="true">\u00b7</span> <a href="tel:${esc(cand.phone)}">${esc(cand.phone)}</a>` : ""}
          <span aria-hidden="true">\u00b7</span> Applied to <strong>${esc(job.title)}</strong></p></div>
        <a class="resume-button" href="${esc(resume.file)}" target="_blank" rel="noopener">Open r\u00e9sum\u00e9 <span aria-hidden="true">\u2197</span></a></header>

      <section class="application-toolbar" aria-label="Application actions">
        <form class="status-form" method="post" id="status-form"><label for="application-status">Application status</label>
          <div class="status-form__controls"><select id="application-status" name="status">${DB.APP_STATUS.map((s) => `<option value="${s[0]}"${app.status === s[0] ? " selected" : ""}>${s[1]}</option>`).join("")}</select>
          <button type="submit" class="secondary">Save status</button></div></form></section>

      <div id="ai-panel-host"></div>

      ${p ? `<article class="detail-card parsed-resume"><header class="detail-card__header"><div><p class="card-eyebrow">R\u00e9sum\u00e9 analysis</p><h2>Parsed r\u00e9sum\u00e9</h2></div>
        ${p.total_experience_years !== null && p.total_experience_years !== undefined ? `<p class="experience-total"><strong>${p.total_experience_years}</strong> years experience</p>` : ""}</header>
        ${p.headline ? `<p class="parsed-resume__headline">${esc(p.headline)}</p>` : ""}
        ${p.skills && p.skills.length ? `<section class="parsed-resume__section" aria-labelledby="resume-skills-title"><h3 id="resume-skills-title">Skills</h3><div class="skill-list">${p.skills.map((s) => `<span class="skill-chip">${esc(s)}</span>`).join("")}</div></section>` : ""}
        ${p.experience && p.experience.length ? `<section class="parsed-resume__section" aria-labelledby="resume-experience-title"><h3 id="resume-experience-title">Experience</h3><ol class="experience-list">${p.experience.map((e) => `<li><strong>${esc(e.title)}</strong>${e.company ? `<span>${esc(e.company)}</span>` : ""}<small>${esc(e.start_date)}\u2013${esc(e.end_date)}</small></li>`).join("")}</ol></section>` : ""}</article>`
      : resume.parse_status === "failed" ? `<article class="detail-card parse-error" role="alert"><strong>R\u00e9sum\u00e9 parsing was unavailable.</strong>${resume.parse_error ? `<span>${esc(resume.parse_error)}</span>` : ""}<p>Open the PDF to review this application manually.</p></article>` : ""}

      ${app.cover_letter ? `<article class="detail-card cover-letter"><header class="detail-card__header"><div><p class="card-eyebrow">Candidate submission</p><h2>Cover letter</h2></div></header><div class="cover-letter__content">${U.linebreaks(app.cover_letter)}</div></article>` : ""}

      <article class="detail-card internal-notes"><header class="detail-card__header"><div><p class="card-eyebrow">Private to your team</p><h2>Internal notes</h2></div></header>
        <form method="post" id="notes-form"><label class="sr-only" for="recruiter-notes">Internal notes</label>
          <textarea id="recruiter-notes" name="recruiter_notes" rows="5" maxlength="5000" placeholder="Add interview feedback, follow-up items, or other internal context\u2026">${esc(app.recruiter_notes)}</textarea>
          <div class="form-actions"><button type="submit" class="secondary">Save notes</button></div></form></article>

      <article class="detail-card interviews-card"><header class="detail-card__header"><div><p class="card-eyebrow">Candidate meetings</p><h2>Interviews</h2></div></header>
        <div class="interview-list">${interviews.length ? interviews.map((iv) => {
          const isLink = /^https?:\/\//.test(iv.location);
          return `<article class="interview-item interview-item--${esc(iv.status)}">
            <div class="interview-item__time"><time datetime="${esc(iv.scheduled_at)}">${U.dLong(iv.scheduled_at)}</time><span>${iv.duration_minutes} min \u00b7 ${esc(DB.label(DB.INTERVIEW_MODES, iv.mode))}</span></div>
            <div class="interview-item__details">${U.badge(iv.status, DB.label(DB.INTERVIEW_STATUS, iv.status))}
              ${isLink ? `<a class="interview-item__location" href="${esc(iv.location)}" target="_blank" rel="noopener noreferrer">Join meeting <span aria-hidden="true">\u2197</span></a>` : iv.location ? `<span class="interview-item__location">${esc(iv.location)}</span>` : ""}
              ${iv.notes ? `<p>${esc(iv.notes)}</p>` : ""}</div>
            ${iv.status === "scheduled" ? `<form class="interview-item__actions" method="post" data-interview="${iv.id}"><button name="status" value="completed" class="secondary outline">Mark done</button><button name="status" value="cancelled" class="contrast outline">Cancel</button></form>` : ""}</article>`;
        }).join("") : `<div class="empty-state"><strong>No interviews scheduled</strong><span>Schedule one below when you are ready.</span></div>`}</div>
        <details class="schedule-interview"${interviewErrors ? " open" : ""}><summary>Schedule interview</summary>
          <form method="post" id="interview-form" novalidate>${U.fieldsHTML(interviewFieldDefs())}<div class="form-actions"><button type="submit">Schedule interview</button></div></form></details>
      </article>`;

      mountAIPanel(root.querySelector("#ai-panel-host"), app);

      root.querySelector("#status-form").addEventListener("submit", (e) => {
        e.preventDefault();
        app.status = root.querySelector("#application-status").value; DB.save(); DB.flash("success", "Status updated."); location.reload();
      });
      root.querySelector("#notes-form").addEventListener("submit", (e) => {
        e.preventDefault();
        app.recruiter_notes = root.querySelector("#recruiter-notes").value; DB.save(); DB.flash("success", "Notes saved."); location.reload();
      });
      root.querySelectorAll("[data-interview]").forEach((f) => f.addEventListener("submit", (e) => {
        e.preventDefault();
        const iv = DB.interview(f.dataset.interview);
        iv.status = (e.submitter && e.submitter.value) || "completed"; DB.save();
        interviewValues = null; interviewErrors = null; render();
      }));
      root.querySelector("#interview-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const v = U.formValues(e.target); const err = {};
        const add = (k, m) => { (err[k] = err[k] || []).push(m); };
        if (!v.scheduled_at) add("scheduled_at", "This field is required.");
        else if (new Date(v.scheduled_at).getTime() <= Date.now()) add("scheduled_at", "Interview must be scheduled in the future.");
        const dur = parseInt(v.duration_minutes, 10);
        if (isNaN(dur)) add("duration_minutes", "This field is required.");
        else if (dur < 15) add("duration_minutes", "Ensure this value is greater than or equal to 15.");
        else if (dur > 480) add("duration_minutes", "Ensure this value is less than or equal to 480.");
        if (Object.keys(err).length) { interviewValues = v; interviewErrors = err; render(); return; }
        DB.db.interviews.push({ id: DB.nextId("interview"), application_id: app.id, scheduled_at: new Date(v.scheduled_at).toISOString(),
          duration_minutes: dur, mode: v.mode, location: v.location.trim(), notes: v.notes, status: "scheduled" });
        DB.save(); DB.flash("success", "Interview scheduled."); location.reload();
      });
    }
    render();
  }

  /* ------------------------------------------------------------------ */
  /* router                                                              */
  /* ------------------------------------------------------------------ */
  const ROUTES = {
    "job-list": pageJobList, login: pageLogin, register: pageRegister, "job-detail": pageJobDetail, apply: pageApply,
    "my-applications": pageMyApplications, dashboard: pageDashboard, "job-manage": pageJobManage, "job-form": pageJobForm,
    "job-delete": pageJobDelete, "job-applicants": pageJobApplicants, "application-detail": pageApplicationDetail
  };

  document.addEventListener("DOMContentLoaded", () => {
    const fn = ROUTES[document.body.dataset.page];
    if (fn) fn();
  });
})();
