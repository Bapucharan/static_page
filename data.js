/* ==========================================================================
   TalentAI ATS - static data layer
   Replaces the Django models/views with a small localStorage "database".
   Delete the key `talentai_db_v1` in DevTools (or call TalentDB.reset())
   to restore the demo data.
   ========================================================================== */
(function () {
  "use strict";

  var KEY = "talentai_db_v1";
  var SESSION_KEY = "talentai_session_v1";

  var JOB_TYPES = [
    ["full_time", "Full-time"],
    ["part_time", "Part-time"],
    ["contract", "Contract"],
    ["internship", "Internship"]
  ];
  var JOB_STATUS = [["draft", "Draft"], ["open", "Open"], ["closed", "Closed"]];
  var APP_STATUS = [
    ["applied", "Applied"], ["screening", "Screening"], ["interview", "Interview"],
    ["offer", "Offer"], ["hired", "Hired"], ["rejected", "Rejected"]
  ];
  var INTERVIEW_MODES = [["video", "Video call"], ["phone", "Phone"], ["onsite", "On-site"]];
  var INTERVIEW_STATUS = [["scheduled", "Scheduled"], ["completed", "Completed"], ["cancelled", "Cancelled"]];

  function label(list, value) {
    for (var i = 0; i < list.length; i++) if (list[i][0] === value) return list[i][1];
    return value;
  }

  function iso(daysFromNow, hour, minute) {
    var d = new Date();
    d.setDate(d.getDate() + daysFromNow);
    if (hour !== undefined) d.setHours(hour, minute || 0, 0, 0);
    return d.toISOString();
  }

  /* ----------------------------- seed ----------------------------- */
  function seed() {
    var users = [
      { id: 1, email: "recruiter@talentai.demo", password: "demo1234", first_name: "Priya", last_name: "Sharma", role: "recruiter", company_name: "Northwind Labs", phone: "" },
      { id: 2, email: "candidate@talentai.demo", password: "demo1234", first_name: "Aarav", last_name: "Mehta", role: "candidate", company_name: "", phone: "+91 98765 43210" },
      { id: 3, email: "hr@helixsystems.demo", password: "demo1234", first_name: "Rahul", last_name: "Verma", role: "recruiter", company_name: "Helix Systems", phone: "" }
    ];

    var skillPool = ["python", "django", "postgresql", "celery", "redis", "docker", "git", "rest apis", "aws", "sql", "react", "javascript"];
    var names = [
      ["Ananya", "Iyer"], ["Rohan", "Gupta"], ["Sneha", "Patel"], ["Vikram", "Singh"], ["Meera", "Nair"],
      ["Karan", "Malhotra"], ["Divya", "Reddy"], ["Arjun", "Kapoor"], ["Neha", "Joshi"], ["Siddharth", "Rao"],
      ["Pooja", "Bansal"], ["Aditya", "Chopra"], ["Ishita", "Desai"], ["Manish", "Kumar"], ["Tanvi", "Shah"],
      ["Harsh", "Agarwal"], ["Kavya", "Menon"], ["Nikhil", "Bhat"], ["Riya", "Sethi"], ["Yash", "Thakur"],
      ["Simran", "Kaur"], ["Dev", "Pillai"], ["Aisha", "Khan"]
    ];

    var nextUserId = 4;
    var candidates = names.map(function (n) {
      var u = {
        id: nextUserId++, email: (n[0] + "." + n[1]).toLowerCase() + "@example.com", password: "demo1234",
        first_name: n[0], last_name: n[1], role: "candidate", company_name: "", phone: ""
      };
      users.push(u);
      return u;
    });

    var jobs = [
      { id: 1, recruiter_id: 1, title: "Senior Backend Engineer", company_name: "Northwind Labs", location: "Bengaluru, India", is_remote: false, job_type: "full_time", description: "We are looking for a Senior Backend Engineer to design and scale the services that power our hiring platform.\n\nYou will own APIs end to end, mentor engineers, and work closely with product and data teams to ship reliable features.\n\nWhat you will do:\n- Design and build Django REST services\n- Optimise PostgreSQL queries and background jobs\n- Improve observability and developer experience", required_skills: ["celery", "django", "docker", "postgresql", "python", "redis"], min_experience_years: 5, status: "open", deadline: null, created_at: iso(-30) },
      { id: 2, recruiter_id: 1, title: "Frontend Developer", company_name: "Northwind Labs", location: "", is_remote: true, job_type: "full_time", description: "Join our product team to build accessible, fast and delightful interfaces in React and TypeScript.\n\nYou will collaborate with designers to turn ideas into polished experiences.", required_skills: ["css", "html", "javascript", "react", "typescript"], min_experience_years: 3, status: "open", deadline: iso(45).slice(0, 10), created_at: iso(-26) },
      { id: 3, recruiter_id: 1, title: "Data Analyst", company_name: "Northwind Labs", location: "Mumbai, India", is_remote: false, job_type: "full_time", description: "Turn hiring data into insight. You will build dashboards, run funnel analyses and help leadership understand what makes a great hire.", required_skills: ["excel", "python", "sql", "tableau"], min_experience_years: 2, status: "open", deadline: null, created_at: iso(-22) },
      { id: 4, recruiter_id: 1, title: "DevOps Engineer", company_name: "Northwind Labs", location: "", is_remote: true, job_type: "full_time", description: "Own our cloud infrastructure, CI/CD pipelines and reliability practices. You will automate everything that can be automated.", required_skills: ["aws", "bash", "ci/cd", "docker", "kubernetes", "linux", "python", "terraform"], min_experience_years: 4, status: "open", deadline: null, created_at: iso(-18) },
      { id: 5, recruiter_id: 1, title: "UI/UX Designer", company_name: "Northwind Labs", location: "New Delhi, India", is_remote: false, job_type: "contract", description: "A 6-month contract to redesign our candidate experience. You will run research, prototype and hand off polished designs.", required_skills: ["figma", "prototyping", "user research"], min_experience_years: 3, status: "open", deadline: null, created_at: iso(-15) },
      { id: 6, recruiter_id: 1, title: "Machine Learning Intern", company_name: "Northwind Labs", location: "Pune, India", is_remote: false, job_type: "internship", description: "Work with our AI team on résumé parsing and matching models. A great first step into applied machine learning.", required_skills: ["numpy", "pandas", "python", "pytorch"], min_experience_years: 0, status: "open", deadline: null, created_at: iso(-12) },
      { id: 7, recruiter_id: 3, title: "QA Automation Engineer", company_name: "Helix Systems", location: "Hyderabad, India", is_remote: false, job_type: "full_time", description: "Build and maintain automated test suites that keep our releases boring in the best possible way.", required_skills: ["cypress", "javascript", "selenium", "testing"], min_experience_years: 2, status: "open", deadline: null, created_at: iso(-10) },
      { id: 8, recruiter_id: 3, title: "Product Manager", company_name: "Helix Systems", location: "Gurugram, India", is_remote: false, job_type: "full_time", description: "Lead the roadmap for our analytics suite. You will talk to customers daily and translate needs into crisp specs.", required_skills: ["analytics", "roadmapping", "sql", "stakeholder management"], min_experience_years: 4, status: "open", deadline: null, created_at: iso(-9) },
      { id: 9, recruiter_id: 3, title: "Technical Writer", company_name: "Helix Systems", location: "", is_remote: true, job_type: "part_time", description: "Write clear developer documentation, tutorials and release notes for our public APIs.", required_skills: ["api documentation", "markdown", "technical writing"], min_experience_years: 1, status: "open", deadline: null, created_at: iso(-8) },
      { id: 10, recruiter_id: 3, title: "Android Developer", company_name: "Helix Systems", location: "Chennai, India", is_remote: false, job_type: "full_time", description: "Build a smooth, native Android experience used by hundreds of thousands of people every day.", required_skills: ["android", "coroutines", "jetpack compose", "kotlin"], min_experience_years: 3, status: "open", deadline: null, created_at: iso(-6) },
      { id: 11, recruiter_id: 3, title: "Cloud Security Analyst", company_name: "Helix Systems", location: "", is_remote: true, job_type: "contract", description: "Review cloud configurations, triage findings and help teams ship securely.", required_skills: ["aws", "iam", "siem", "threat modeling"], min_experience_years: 3, status: "open", deadline: null, created_at: iso(-4) },
      { id: 12, recruiter_id: 3, title: "Customer Success Associate", company_name: "Helix Systems", location: "Noida, India", is_remote: false, job_type: "full_time", description: "Help customers get value from our product from day one and turn feedback into improvements.", required_skills: ["communication", "crm", "onboarding"], min_experience_years: 1, status: "open", deadline: null, created_at: iso(-3) },
      { id: 13, recruiter_id: 1, title: "Site Reliability Engineer", company_name: "Northwind Labs", location: "Bengaluru, India", is_remote: false, job_type: "full_time", description: "Draft posting: define SLOs, run incident reviews and improve the reliability of our platform.", required_skills: ["go", "kubernetes", "observability", "prometheus"], min_experience_years: 4, status: "draft", deadline: null, created_at: iso(-2) },
      { id: 14, recruiter_id: 1, title: "Technical Recruiter", company_name: "Northwind Labs", location: "Remote", is_remote: true, job_type: "full_time", description: "This role has been filled. Thank you to everyone who applied.", required_skills: ["interviewing", "sourcing"], min_experience_years: 2, status: "closed", deadline: null, created_at: iso(-60) }
    ];

    function parsedFor(user, matched, extra) {
      var skills = matched.concat(extra || []);
      return {
        headline: "Software professional with hands-on experience in " + (skills.slice(0, 3).join(", ") || "modern tooling"),
        total_experience_years: 2 + (user.id % 7),
        skills: skills.map(function (s) { return s.replace(/\b\w/g, function (c) { return c.toUpperCase(); }); }),
        experience: [
          { title: "Software Engineer", company: "Acme Technologies", start_date: "2021", end_date: "Present" },
          { title: "Associate Engineer", company: "BrightPath Solutions", start_date: "2018", end_date: "2021" }
        ]
      };
    }

    var resumes = [];
    var applications = [];
    var interviews = [];
    var nextResume = 1, nextApp = 1, nextInterview = 1;

    function addApplication(job, user, score, status, aiStatus, daysAgo) {
      var req = job.required_skills;
      var matchCount = Math.round(req.length * (score / 100));
      var matched = req.slice(0, matchCount);
      var missing = req.slice(matchCount);
      var resume = {
        id: nextResume++, owner_id: user.id, original_filename: user.first_name + "_" + user.last_name + "_Resume.pdf",
        file: "assets/resumes/resume-" + (nextResume % 2 === 0 ? 1 : 2) + ".pdf", uploaded_at: iso(-daysAgo - 1),
        parse_status: "done", parse_error: "",
        parsed_data: parsedFor(user, matched, ["git", "communication"])
      };
      resumes.push(resume);
      var a = {
        id: nextApp++, job_id: job.id, candidate_id: user.id, resume_id: resume.id,
        cover_letter: "Hello team,\n\nI am excited to apply for the " + job.title + " role at " + job.company_name + ". My background aligns closely with what you are looking for and I would love the chance to contribute.\n\nThank you for your time and consideration.\n\n" + user.first_name,
        status: status, recruiter_notes: "", match_score: aiStatus === "done" ? score : null,
        ai_summary: aiStatus === "done" ? user.first_name + " shows " + (score >= 75 ? "a strong" : score < 40 ? "a limited" : "a moderate") + " alignment with the role, with relevant experience across " + (matched.slice(0, 3).join(", ") || "adjacent areas") + ". " + (missing.length ? "Consider probing depth in " + missing.slice(0, 2).join(" and ") + "." : "No notable gaps were identified.") : "",
        matched_skills: aiStatus === "done" ? matched : [], missing_skills: aiStatus === "done" ? missing : [],
        ai_status: aiStatus, ai_error: "", applied_at: iso(-daysAgo)
      };
      applications.push(a);
      return a;
    }

    // 23 applicants for the first job (exercises pagination: 20 per page)
    var scores = [92, 88, 81, 77, 75, 71, 68, 64, 59, 55, 52, 48, 44, 41, 38, 35, 31, 26, 90, 83, 62, 47, 29];
    var statuses = ["applied", "screening", "interview", "offer", "hired", "rejected", "applied", "screening"];
    candidates.forEach(function (c, i) {
      var ai = "done";
      if (i === 21) ai = "pending";
      addApplication(jobs[0], c, scores[i], statuses[i % statuses.length], ai, 1 + (i % 28));
    });
    // a failed AI assessment example
    var failed = applications[22];
    failed.ai_status = "failed"; failed.ai_error = "The AI provider timed out."; failed.match_score = 24;
    failed.ai_summary = ""; failed.matched_skills = ["python"]; failed.missing_skills = jobs[0].required_skills.slice(1);

    // a few applicants for other Northwind jobs
    [[1, 2, 79, "screening"], [2, 3, 66, "applied"], [3, 4, 85, "interview"], [4, 5, 58, "applied"], [5, 6, 45, "applied"]].forEach(function (r) {
      addApplication(jobs[r[1] - 1 === 0 ? 1 : r[1] - 1], candidates[r[0] + 5], r[2], r[3], "done", 3 + r[0]);
    });

    // demo candidate (candidate@talentai.demo) applications
    var demo = users[1];
    var a1 = addApplication(jobs[1], demo, 82, "screening", "done", 7);
    var a2 = addApplication(jobs[2], demo, 70, "interview", "done", 12);
    addApplication(jobs[4], demo, 55, "rejected", "done", 20);
    addApplication(jobs[6], demo, 61, "applied", "done", 2);

    // interviews
    interviews.push({ id: nextInterview++, application_id: a2.id, scheduled_at: iso(2, 15, 30), duration_minutes: 45, mode: "video", location: "https://meet.example.com/talentai-demo", notes: "Focus on SQL and dashboards experience.", status: "scheduled" });
    interviews.push({ id: nextInterview++, application_id: a1.id, scheduled_at: iso(4, 11, 0), duration_minutes: 30, mode: "phone", location: "", notes: "", status: "scheduled" });
    interviews.push({ id: nextInterview++, application_id: 3, scheduled_at: iso(5, 10, 0), duration_minutes: 60, mode: "onsite", location: "Northwind Labs HQ, Bengaluru", notes: "Technical round with the platform team.", status: "scheduled" });
    interviews.push({ id: nextInterview++, application_id: 1, scheduled_at: iso(-3, 14, 0), duration_minutes: 45, mode: "video", location: "https://meet.example.com/past-call", notes: "Great culture fit.", status: "completed" });

    return {
      users: users, jobs: jobs, resumes: resumes, applications: applications, interviews: interviews,
      seq: { user: nextUserId, job: 15, resume: nextResume, application: nextApp, interview: nextInterview }
    };
  }

  /* ----------------------------- store ---------------------------- */
  var db = null;

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) { db = JSON.parse(raw); return; }
    } catch (e) { /* storage unavailable */ }
    db = seed();
    save();
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* ignore */ }
  }

  load();

  function byId(list, id) {
    id = Number(id);
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  var TalentDB = {
    JOB_TYPES: JOB_TYPES, JOB_STATUS: JOB_STATUS, APP_STATUS: APP_STATUS,
    INTERVIEW_MODES: INTERVIEW_MODES, INTERVIEW_STATUS: INTERVIEW_STATUS,
    label: label,

    get db() { return db; },
    save: save,
    reset: function () { localStorage.removeItem(KEY); localStorage.removeItem(SESSION_KEY); location.href = "index.html"; },
    nextId: function (kind) { var id = db.seq[kind]; db.seq[kind] = id + 1; return id; },

    user: function (id) { return byId(db.users, id); },
    job: function (id) { return byId(db.jobs, id); },
    resume: function (id) { return byId(db.resumes, id); },
    application: function (id) { return byId(db.applications, id); },
    interview: function (id) { return byId(db.interviews, id); },
    userByEmail: function (email) {
      email = String(email || "").trim().toLowerCase();
      for (var i = 0; i < db.users.length; i++) if (db.users[i].email === email) return db.users[i];
      return null;
    },

    /* --- session (replaces Django auth) --- */
    currentUser: function () {
      try {
        var id = localStorage.getItem(SESSION_KEY);
        return id ? byId(db.users, id) : null;
      } catch (e) { return null; }
    },
    login: function (user) { try { localStorage.setItem(SESSION_KEY, String(user.id)); } catch (e) { /* ignore */ } },
    logout: function () { try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ } },

    /* --- flash messages (replaces django.contrib.messages) --- */
    flash: function (tag, text) {
      try {
        var q = JSON.parse(sessionStorage.getItem("talentai_flash") || "[]");
        q.push({ tag: tag, text: text });
        sessionStorage.setItem("talentai_flash", JSON.stringify(q));
      } catch (e) { /* ignore */ }
    },
    takeFlash: function () {
      try {
        var q = JSON.parse(sessionStorage.getItem("talentai_flash") || "[]");
        sessionStorage.removeItem("talentai_flash");
        return q;
      } catch (e) { return []; }
    }
  };

  window.TalentDB = TalentDB;
})();
