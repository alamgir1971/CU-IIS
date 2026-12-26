# Modules: what exists and what could come next

Compared on 26 December 2026 with three sources:

- **KU:** the public module map of [Khulna University's ERP](https://erp.ku.ac.bd/). Only the module names are public.
- **Pipilika:** the feature pages of [Pipilikasoft's university system](https://pipilikasoft.com/university-management-system-bd/useful-demos-video/). Its demo videos were not watched.
- **CU report:** a [requirements report for a University of Chittagong ERP](https://saleheenshafiq9.github.io/files/cu.pdf) from the University of Dhaka's Institute of Information Technology, August 2023. It was read through automated extracts, and the available text stops partway through the hall seat section.

## Already here

| Module | KU | Pipilika | CU report |
|---|---|---|---|
| Course registration and approval | Yes | Yes | Yes |
| Marks, results, promotion | Yes | Yes | Yes |
| Class routine without clashes | | Yes | Yes |
| Exam schedule and admit cards | | Yes | Yes |
| Hall seats | | Yes | Yes |
| Transcript and certificate requests with dues clearance | | Yes | Yes |
| Separate logins for department, hall, examination and accounts offices | Yes | Yes | Yes |
| Outcome-based results: two examiners, third examiner, decoding, tabulation, grade sheets, CLO attainment | | Yes | Partly |
| Notices | Yes | Yes | Yes |
| Dues, scholarships, attendance, course materials | | Yes | Partly |

## Suggested order for the rest

| Order | Module | Found in | Why here | Needed from CU |
|---|---|---|---|---|
| 1 | Online payment of dues, with receipts | Pipilika, CU report | Payments are typed in by hand now | A merchant account with a payment gateway |
| 2 | Exam duties and examiners' bills | CU's Soil Science result system | Examiners are already in the system | Rates and bill forms |
| 3 | Admission: application, shortlist, admit card, enrolment | All | Feeds new students into the system | Admission rules, and whether to replace the present admission site |
| 4 | Teacher and staff leave, then payroll | Pipilika, CU report | Teachers are already in the system | Leave rules and pay scales |
| 5 | Library: catalogue, loans, fines | All | Stands alone | The present catalogue |
| 6 | Teacher evaluation, programme outcomes and accreditation reports (IQAC) | KU, Pipilika | Needs several terms of data | Forms in use |
| 7 | Recruitment and job portal | KU, CU report | Stands alone | Recruitment steps |
| 8 | Transport, medical centre, guest house, inventory, service requests | Varies | Separate offices, few links to student data | Each office's process |
| 9 | SMS and email messages, single sign-on | KU, Pipilika | Notices stay inside the system now | An SMS provider and the university email service |
