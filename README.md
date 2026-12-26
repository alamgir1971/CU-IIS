# CU Institutional Information System

A web system for the University of Chittagong where students register for courses and see results, teachers enter marks, and the administration runs it all. Its features follow the [BUET BIIS replica](https://github.com/Tamim-saad/CSE-216-Database) (MIT licence). The code here is written from scratch.

This is not an official University of Chittagong product.

## What it does

| Students | Teachers | Administration |
|---|---|---|
| Register for courses, retakes and improvements | Approve advisees' registrations | Add students one by one or from CSV |
| See results, GPA and CGPA, and print them | Enter attendance, class and exam marks | Manage teachers, courses, programmes, departments and halls |
| See dues and receipts | Recommend scholarship applications | Open and close registration, assign course teachers |
| Apply for scholarships | See advisees' results and dues | Publish results, promote and graduate students |
| See the class routine, exam schedule and course materials | See their routine and share course materials | Build the class routine and exam schedule without clashes |
| Print the admit card and registration slip | Fill marks from a spreadsheet | Release admit cards |
| Apply for a hall seat, request transcripts and certificates | Update contact details | Allot hall seats, handle document requests |
| See course learning outcomes (OBE programmes) | Mark exam scripts by code as examiner | Examiners, decoding, tabulation and grade sheets |
| Update contact details | | Dues, attendance fees, scholarships, notices, activity log |

## Run it

You need [Node.js](https://nodejs.org) 20 or newer and MySQL 8 or MariaDB 10.6 or newer.

1. Create an empty database and a user:

   ```sql
   CREATE DATABASE cu_iis CHARACTER SET utf8mb4;
   CREATE USER 'cu_iis'@'localhost' IDENTIFIED BY 'choose-a-password';
   GRANT ALL ON cu_iis.* TO 'cu_iis'@'localhost';
   ```

2. Copy `.env.example` to `.env`. Fill in `DB_PASS` and `JWT_SECRET`. The file shows how to make the secret.
3. Install, load the demo data and start:

   ```
   npm install
   npm run db:demo
   npm start
   ```

4. Open http://localhost:3000. Every demo account uses the password `demo1234`:

   | ID | Role |
   |---|---|
   | `admin` | Administration |
   | `dept-cse` | Department office, CSE |
   | `hall-alawal` | Hall office, Alawal Hall |
   | `exam` | Examination office |
   | `accounts` | Accounts office |
   | `T1001` | Teacher and advisor |
   | `T3001`, `T3002`, `T3003` | Teachers and examiners in the outcome-based programme |
   | `25701001` | Student |

**For real use,** start from another empty database, set `ADMIN_PASSWORD` in `.env` and run `npm run db:setup` instead of `db:demo`. It adds CU's faculties, departments and halls, but no people or courses. Serve the site over HTTPS and set `COOKIE_SECURE=1`. If a reverse proxy is in front, set `TRUST_PROXY=1`.

**To put it on your own server,** follow [docs/HOSTING.md](docs/HOSTING.md). It sets up the database, HTTPS and backups with Docker.

**Updating an existing copy:** after pulling new code, run `npm install`, then `npm run db:update`. It adds new tables and keeps your data. Back up the database first.

## Office logins

The administrator adds these under Office logins. Each opens only its own pages, and anything else is refused.

| Office | Can do |
|---|---|
| Department | Add and edit its own students and reset their passwords. Manage its own courses, course teachers and class routine. Prepare its own outcome-based results. See its teachers and attendance |
| Hall | Seats, applications and residents of its own hall |
| Examination | Exam schedule, admit cards, preparing outcome-based results, publishing results, promotion, document requests |
| Accounts | Dues, payments, attendance fees |

Only the administrator can add teachers, start a period, open registration, decide scholarships, post notices and change the setup. The access list is in `src/offices.js`.

## How a term runs

1. Administration starts an academic period, gives each course a teacher and opens registration.
2. Students register, and their advisors approve.
3. Administration adds the class routine and exam schedule, records attendance fees and releases admit cards.
4. Administration closes registration. Teachers enter marks and submit them, which locks them.
5. Administration publishes the results, or returns them to the teacher for correction.
6. Administration opens Promotion, checks each outcome and applies it.

## Outcome-based results

Each programme uses the ordinary method above or outcome-based education (OBE). The administrator chooses it under Setup, before any marks are entered. The process and rules follow the Student Result Management System of CU's Department of Soil Science.

1. The course teacher sets up the course: its type, its course learning outcomes (CLOs), the formative items and the exam questions. Each item and question part has marks and a CLO. A question can have an "or" version.
2. The examination or department office chooses the examiners and gives each script a code.
3. Examiners 1 and 2 mark the scripts by code. They never see student names. Marks can also be typed in from paper.
4. If the two totals differ by 10 or more, the script goes to the third examiner.
5. When every script has its final mark, the office gives the student ID of each code. A student with no script is absent (X).
6. The course teacher submits the formative marks. A practical course has only this sheet, with all marks entered by student ID.
7. The office finishes the result, and the examination office publishes it.

The office can return any sheet for correction, and print the tabulation sheet (A3, by hall), grade sheets with CLO reports on the back (A4), the course summary and a class CLO report. Browsers print these to PDF.

| Rule | Value | Where to change it |
|---|---|---|
| Third examiner | Totals differ by 10 or more | Setup, per programme |
| Summative mark | Average of the two closest totals, rounded up. If two pairs are equally close, the higher pair counts (our choice, not confirmed) | `src/obe.js` |
| Totals | Each examiner's total and the formative total are rounded up | `src/obe.js` |
| Pass in a course | At least 40% in the formative part and 40% in the summative part, otherwise F | Setup, per programme |
| Semester GPA | Points divided by credits taken, rounded to the nearest hundredth. F and X count as 0 | `src/grading.js` |
| Semester pass and degree | GPA of 2.00 and CGPA of 2.25. Enter these when you add the programme | Setup, per programme |
| CLO of a student | 40% from formative and 60% from summative marks linked to it. Attained at 50% | Setup, per programme |
| CLO of a class | Achieved when 60% of students attain it | Setup, per programme |

Not covered yet: sessional and viva courses added up over all years, and examiners' bills.

## Academic rules

These are the rules of the ordinary method. Outcome-based programmes share the grade scale. The rules below come from CU's [B.S.S. (Hons.) ordinance 2009-2010](https://econ-cu.netlify.app/Ordinance_BSS_Hon.pdf). The grade scale also matches the [M.S. ordinance of the Faculty of Science](https://cu.ac.bd/assets/sectionacademicinfo/51_1583012520_0_4B0QKRXKC8.pdf). **Other faculties may use different rules, so check them against the current ordinance before real use.**

| Rule | Value | Where to change it |
|---|---|---|
| Grades | 80+ A+ 4.00, 75 A 3.75, 70 A- 3.50, 65 B+ 3.25, 60 B 3.00, 55 B- 2.75, 50 C+ 2.50, 45 C 2.25, 40 D 2.00, below F | `src/grading.js` |
| Absent from the exam | X, counted as 0 | `src/grading.js` |
| GPA rounding | Second decimal goes up if the third or fourth is not zero | `src/grading.js` |
| Promotion | GPA of at least 1.75 | Setup, per programme |
| Degree | CGPA of at least 2.25, and the promotion GPA in every year or semester | Setup, per programme |
| Attendance | 70% needed. Fee of Tk 1,000 from 60%, Tk 3,000 from 50%, Tk 7,000 from 40% | `src/grading.js` |
| Improvement | C or D, once. F and X can be retaken. The best attempt counts | `src/routes/student.js` |
| Sessional and viva | Can be left out of the yearly GPA and counted only in the CGPA | Per course |

Not covered yet: the separate minimum for sessional and viva-voce, the extra points from the non-credit English course, the limits on years of study and readmission, and online payment.

The names of faculties, departments and halls come from Wikipedia (December 2026) and can be edited under Setup. The demo programmes, courses, people and marks are invented.

[docs/ROADMAP.md](docs/ROADMAP.md) compares this system with others and suggests what to build next.

## Tests

Create a second database whose name ends in `_test`, by default `cu_iis_test`, and give the same user access to it. **The tests erase it.** Then run `npm test`.

## Code

`db/schema.sql` has the first tables and `db/updates/` has later changes to them, `src/routes/` has one file per role, `src/grading.js` and `src/records.js` have the academic rules, and `views/` has the pages. Outcome-based calculations are in `src/obe.js`, and loading and saving them is in `src/obe-records.js`.
