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
| Update contact details | Update contact details | Dues, attendance fees, scholarships, notices, activity log |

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
   | `T1001` | Teacher and advisor |
   | `25701001` | Student |

**For real use,** start from another empty database, set `ADMIN_PASSWORD` in `.env` and run `npm run db:setup` instead of `db:demo`. It adds CU's faculties, departments and halls, but no people or courses. Serve the site over HTTPS and set `COOKIE_SECURE=1`. If a reverse proxy is in front, set `TRUST_PROXY=1`.

## How a term runs

1. Administration starts an academic period, gives each course a teacher and opens registration.
2. Students register, and their advisors approve.
3. Administration closes registration. Teachers enter marks and submit them, which locks them.
4. Administration publishes the results, or returns them to the teacher for correction.
5. Administration opens Promotion, checks each outcome and applies it.

## Academic rules

The rules below come from CU's [B.S.S. (Hons.) ordinance 2009-2010](https://econ-cu.netlify.app/Ordinance_BSS_Hon.pdf). The grade scale also matches the [M.S. ordinance of the Faculty of Science](https://cu.ac.bd/assets/sectionacademicinfo/51_1583012520_0_4B0QKRXKC8.pdf). **Other faculties may use different rules, so check them against the current ordinance before real use.**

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

## Tests

Create a second database whose name ends in `_test`, by default `cu_iis_test`, and give the same user access to it. **The tests erase it.** Then run `npm test`.

## Code

`db/schema.sql` has the tables, `src/routes/` has one file per role, `src/grading.js` and `src/records.js` have the academic rules, and `views/` has the pages.
