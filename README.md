# TalentAI ATS – static frontend

Static HTML / CSS / JS version of the Django + HTMX frontend. The markup, class names
and `css/app.css` are unchanged, so the UI looks the same as the original.

## Run
Open `index.html` in a browser (or serve the folder: `python -m http.server 8000`).
Pico CSS and the Inter font still load from their CDNs, exactly as in the original `base.html`.

## Demo accounts (password: `demo1234`)
- Recruiter: `recruiter@talentai.demo`
- Candidate: `candidate@talentai.demo`
You can also create new accounts on the Register page.

## Structure
- `index.html` – job list (search, filters, pagination)
- `login.html`, `register.html`
- `job-detail.html?id=`, `apply.html?id=`
- `my-applications.html` (candidate)
- `dashboard.html`, `job-manage.html`, `job-form.html[?id=]`, `job-delete.html?id=`,
  `job-applicants.html?id=`, `application-detail.html?id=` (recruiter)
- `css/app.css` – your original stylesheet
- `js/data.js` – demo data + localStorage "database" (replaces Django models/auth)
- `js/common.js` – nav, flash messages, form rendering, pagination helpers
- `js/pages.js` – one controller per page (replaces views + HTMX)
- `assets/resumes/` – the two sample PDFs from your `media/` folder

## Notes
- Data is saved in the browser's localStorage. Reset it with `TalentDB.reset()` in DevTools.
- The AI scoring is simulated in JS (no Groq/Celery); uploaded résumés reuse a sample PDF.
