# Roadmap

Request (14 Dec): separate chat and dashboard, doctor sign-in, per-clinic data.

- [ ] Database: clinics table, clinic_id on every clinic table, clinic-scoped booking functions
- [ ] Service + server functions scoped to a clinic (dashboard = signed-in owner, chat = clinic link)
- [ ] Sign-in pages: /auth (email + password only), /reset-password, protected /dashboard
- [ ] Public patient chat at /c/<clinic link>; landing page at /; split-screen removed
- [ ] Clinic name / doctor name editable in Schedule & Rules
- [ ] Verify isolation between two clinics, sign-in gate, chat link
