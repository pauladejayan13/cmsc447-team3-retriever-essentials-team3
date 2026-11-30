# SCRUM-28: Dashboard login

This change adds a UMBC-inspired black/gold login page and functional local
account authentication. It is not UMBC SSO. Choose a separate dashboard password.

## Install on your Windows checkout

Stop both development terminals with Ctrl+C. In the existing project, use a new
terminal and check `git status` first. Preserve any unrelated edits before copying
files. The provided `changes` folder mirrors the project structure; copy its
contents into your existing repository and merge folders/replace matching files.
Do not replace your entire repository or delete its .git directory.

From the repository root:

```powershell
cd backend
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m app.create_user
```

Enter an email and choose a new password of 12-128 characters. Password input is
hidden, so nothing appears while typing. The confirmation must match. The command
creates the account in your configured database. No default credentials are used.
There is no need to run `app.seed` again or delete your existing database.

Start the backend:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

In a second terminal, from the repository root:

```powershell
cd frontend
npm.cmd run dev
```

Visit http://localhost:5173 and use the account you just created. Existing
frontend dependencies are unchanged. If necessary run `npm.cmd ci` first.

Docker users: `docker compose up --build`, then in another terminal run
`docker compose exec backend python -m app.create_user`.

## Try the feature

1. Opening the app while signed out displays the login form.
2. An incorrect password displays a generic error; unknown emails get the same error.
3. Show/Hide toggles password visibility without submitting the form.
4. Valid credentials open the existing dashboard, with your email in the sidebar.
5. Refresh keeps you signed in using an HttpOnly session cookie.
6. Log out returns to the login page and revokes the server session.
7. After 30 minutes without server requests, the session expires. The UI also hides after 30 minutes without user interaction.
8. Five failed attempts from a client address in 15 minutes block further logins until failures age out. For a normal demonstration, avoid intentionally locking yourself out.

## Tests

In a new terminal, from the repository root:

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -q
cd ..\frontend
npm.cmd run build
```

## Make two commits in your existing repository

From the repository root, check `git branch --show-current`. The intended target
for this handoff is `SCRUM-23-walking-skeleton`, as requested. If your team wants
a story branch/PR instead, first run `git switch -c SCRUM-28-login`.

Review `git diff` and stage only these files; do not use `git add .` for this handoff.

Backend commit:

```powershell
git add backend/app/auth.py backend/app/create_user.py backend/app/main.py backend/app/models.py backend/requirements.txt backend/tests/conftest.py backend/tests/test_api.py backend/tests/test_auth.py
git diff --cached --stat
git commit -m "SCRUM-28: Add local account authentication and session tests"
```

Frontend/documentation commit:

```powershell
git add frontend/src/App.tsx frontend/src/api.ts frontend/src/pages/Login.tsx frontend/src/styles.css .gitignore README.md SECURITY.md SCRUM-28-SETUP.md
git diff --cached --stat
git commit -m "SCRUM-28: Add UMBC-inspired login screen and setup guide"
```

If Git asks for your identity, set your own name and GitHub email using
`git config user.name "Your Name"` and `git config user.email "your-email"`,
then retry the commit. Do not use someone else's identity.

After tests pass and you have reviewed the changes, push the branch you are on:

```powershell
git push origin SCRUM-23-walking-skeleton
```

If you created `SCRUM-28-login`, use `git push -u origin SCRUM-28-login` instead
and open the team's usual pull request. Do not force-push. If the remote has newer
commits, stop and reconcile those changes first.

## Scope and implementation

- `backend/app/auth.py`: User, LoginSession, LoginAttempt; login/me/logout endpoints.
- `backend/app/create_user.py`: interactive local account provisioning.
- `backend/app/main.py`: authentication dependency on every existing data route.
- `frontend/src/pages/Login.tsx`: accessible labels, loading/error states and password toggle.
- `frontend/src/App.tsx`: session bootstrap, login gate, expiry handling and logout.
- `frontend/src/api.ts`: same-origin cookie requests and session-expiry notification.
- No default passwords, external sign-in provider buttons or fake password-reset links.
- No real UMBC passwords, student IDs, or student records are required.
- New SQL tables are additive; existing dashboard tables/data are unchanged.
- Authentication is implemented; roles/department authorization, SSO, password reset,
  audit logging, migrations and HTTPS deployment remain separate work.
- The login limiter assumes one backend worker. Multi-worker deployment needs a
  shared atomic limiter and explicit trusted-proxy configuration.

## Validation at handoff

- 27 backend tests passed, including all existing dashboard tests.
- TypeScript + Vite production build passed (existing bundle-size warning).
- Bandit found one existing low-severity warning in the fake-data seed generator.
- npm audit found 3 existing dependency vulnerabilities (esbuild, source-map-js,
  Vite); dependencies were not upgraded as part of this story.
- See VALIDATION.txt in the delivery bundle for browser verification details.
